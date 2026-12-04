'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import type { CodeEditorInlineAssistConfig, CodeEditorInlinePhase, CodeEditorInlinePresetAction } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isConfigUsableForPromptAssist, type PromptAssistAction, runPromptAssistWithAi } from '@/lib/agent/prompt-assist'

interface UseInlinePromptAssistOptions {
  promptId: string
  name: string
  description: string
  content: string
  onApplyContent: (next: string) => void
}

/**
 * Manages the 4 inline AI states (`idle` -> `assist` -> `generating` -> `review`)
 * inside `CodeEditor` without side-panel chat chrome or mutating draft text before approval.
 */
export function useInlinePromptAssist({ promptId, name, description, content, onApplyContent }: UseInlinePromptAssistOptions): CodeEditorInlineAssistConfig {
  const t = useT()
  const agent = useOptionalAgent()

  const [phase, setPhase] = useState<CodeEditorInlinePhase>('idle')
  const [instruction, setInstruction] = useState('')
  const [candidate, setCandidate] = useState('')
  const [runningAction, setRunningAction] = useState<PromptAssistAction>('generate')
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setPhase('idle')
    setInstruction('')
    setCandidate('')
    setError('')
  }, [])

  useEffect(() => {
    reset()
  }, [promptId, reset])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const runAssist = useCallback(
    async (action: PromptAssistAction, customInstruction?: string) => {
      if ((action === 'optimize' || action === 'concise') && !content.trim()) {
        setPhase('assist')
        setError(t('gitAgent.promptsInlineNeedContent') || 'Enter prompt instructions first before optimizing or condensing.')
        return
      }
      if (!agent || !isConfigUsableForPromptAssist(agent.config)) {
        setPhase('assist')
        setError(t('gitAgent.promptsInlineNeedModel') || 'Configure an active AI model channel before using AI Assist.')
        return
      }

      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      setError('')
      setCandidate('')
      setRunningAction(action)
      setPhase('generating')

      const activeProfile = agent.profiles.find((profile) => profile.id === agent.activeProfileId)

      try {
        const result = await runPromptAssistWithAi({
          action,
          instruction: customInstruction ?? instruction,
          name,
          description,
          currentContent: content,
          config: agent.config,
          profileId: agent.activeProfileId,
          profileName: activeProfile?.name,
          redactionOptions: agent.redactionOptions,
          modelFilter: agent.modelFilter,
          signal: controller.signal,
          onDelta: (partial) => {
            if (!controller.signal.aborted) {
              setCandidate(partial)
            }
          },
        })
        if (controller.signal.aborted) return
        setCandidate(result.content)
        setPhase('review')
      } catch (err) {
        const isAbort = (err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted
        if (isAbort) {
          setCandidate('')
          setPhase('assist')
          return
        }
        const rawMessage = err instanceof Error ? err.message : ''
        const message =
          rawMessage === 'NO_ACTIVE_MODEL'
            ? t('gitAgent.promptsInlineNeedModel') || 'Configure an active AI model channel before using AI Assist.'
            : rawMessage || t('gitAgent.promptsInlineErrorFallback') || 'AI assist failed to generate changes.'
        setCandidate('')
        setError(message)
        setPhase('assist')
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
        }
      }
    },
    [agent, content, description, instruction, name, t]
  )

  const handleToggle = useCallback(() => {
    setError('')
    setPhase((prev) => (prev === 'assist' ? 'idle' : 'assist'))
  }, [])

  const handleRunPreset = useCallback(
    (action: CodeEditorInlinePresetAction) => {
      void runAssist(action)
    },
    [runAssist]
  )

  const handleSubmitCustom = useCallback(() => {
    if (!instruction.trim()) return
    void runAssist('custom', instruction)
  }, [instruction, runAssist])

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setCandidate('')
    setPhase('assist')
  }, [])

  const handleAccept = useCallback(() => {
    if (candidate) {
      onApplyContent(candidate)
    }
    setCandidate('')
    setInstruction('')
    setError('')
    setPhase('idle')
  }, [candidate, onApplyContent])

  const handleReject = useCallback(() => {
    setCandidate('')
    setError('')
    setPhase('idle')
  }, [])

  const runningLabel =
    runningAction === 'optimize'
      ? t('gitAgent.promptsInlineRunningOptimize') || 'Optimizing...'
      : runningAction === 'concise'
        ? t('gitAgent.promptsInlineRunningConcise') || 'Condensing...'
        : runningAction === 'custom'
          ? t('gitAgent.promptsInlineRunningCustom') || 'Applying edits...'
          : t('gitAgent.promptsInlineRunningGenerate') || 'Generating...'

  return useMemo(
    () => ({
      phase,
      instruction,
      onInstructionChange: (next: string) => {
        setInstruction(next)
        if (error) setError('')
      },
      candidate,
      runningLabel,
      error,
      hasContent: Boolean(content.trim()),
      onToggle: handleToggle,
      onRunPreset: handleRunPreset,
      onSubmitCustom: handleSubmitCustom,
      onStop: handleStop,
      onAccept: handleAccept,
      onReject: handleReject,
      labels: {
        assistLabel: t('gitAgent.promptsInlineAssistLabel') || 'AI Assist',
        generate: t('gitAgent.promptsInlineActionGenerate') || 'Generate',
        optimize: t('gitAgent.promptsInlineActionOptimize') || 'Optimize',
        concise: t('gitAgent.promptsInlineActionConcise') || 'Concise',
        inputPlaceholder: t('gitAgent.promptsInlineInputPlaceholder') || 'Describe what to generate or change...',
        submit: t('gitAgent.promptsInlineActionGenerate') || 'Run AI assist',
        running: runningLabel,
        stop: t('gitAgent.promptsInlineStop') || 'Stop',
        reviewTitle: t('gitAgent.promptsInlineReviewTitle') || 'Review AI changes',
        reject: t('gitAgent.promptsInlineReject') || 'Reject',
        accept: t('gitAgent.promptsInlineAccept') || 'Accept',
      },
    }),
    [candidate, content, error, handleAccept, handleReject, handleRunPreset, handleStop, handleSubmitCustom, handleToggle, instruction, phase, runningLabel, t]
  )
}
