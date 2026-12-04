import type { ConfirmRequest } from '@/components/confirm/ConfirmProvider'

export type OptionalConfirmFn = ((request: ConfirmRequest) => Promise<boolean>) | null

export interface DangerConfirmInput {
  title: string
  description: string
  confirmLabel?: string
  confirmVariant?: ConfirmRequest['confirmVariant']
  checkbox?: ConfirmRequest['checkbox']
}

/**
 * Prompts with the themed Confirm modal when ConfirmProvider is mounted,
 * falling back to window.confirm for isolated test environments.
 */
export async function requestDangerConfirm(confirmModal: OptionalConfirmFn, input: DangerConfirmInput): Promise<boolean> {
  if (confirmModal) {
    return confirmModal({
      title: input.title,
      description: input.description,
      confirmLabel: input.confirmLabel,
      confirmVariant: input.confirmVariant ?? 'fail',
      ...(input.checkbox ? { checkbox: input.checkbox } : {}),
    })
  }
  input.checkbox?.onChange?.(Boolean(input.checkbox.defaultChecked))
  return typeof window !== 'undefined' ? window.confirm(input.description || input.title) : true
}
