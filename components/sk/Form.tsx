'use client'

import React, { type FormHTMLAttributes, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

export type FormLayout = 'vertical' | 'horizontal'
export type FormControlWidth = 'standard' | 'wide' | 'expanded'
export type FormControlAlign = 'stretch' | 'end'

export interface FormProps extends Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> {
  layout?: FormLayout
  /** Divided hairline separators between consecutive horizontal rows. */
  divided?: boolean
  /** Render a plain container instead of `<form>` when composing inside an outer form or card. */
  as?: 'form' | 'div'
  onSubmit?: FormHTMLAttributes<HTMLFormElement>['onSubmit']
  children: ReactNode
}

/**
 * Unified form container enforcing consistent field gaps across vertical
 * editors (`gap-5`) and horizontal settings rows (`divided` hairline rows).
 */
export function Form({ layout = 'vertical', divided = false, as = 'form', className, children, onSubmit, ...rest }: FormProps) {
  const layoutClasses = divided ? 'flex flex-col divide-y divide-line/60 [&>*:first-child]:pt-0' : layout === 'vertical' ? 'flex flex-col gap-5' : 'flex flex-col'

  if (as === 'div') {
    return (
      <div data-slot="form" data-layout={layout} className={cn(layoutClasses, className)}>
        {children}
      </div>
    )
  }

  return (
    <form data-slot="form" data-layout={layout} onSubmit={onSubmit} className={cn(layoutClasses, className)} {...rest}>
      {children}
    </form>
  )
}

export interface FormSectionProps {
  disabled?: boolean
  divided?: boolean
  className?: string
  children: ReactNode
}

/**
 * Grouped horizontal or vertical section wrapper supporting optional `disabled` propagation via `<fieldset>`.
 */
export function FormSection({ disabled, divided = true, className, children }: FormSectionProps) {
  const classes = cn('min-w-0', divided ? 'flex flex-col divide-y divide-line/60 [&>*:first-child]:pt-0 [&:last-child>*:last-child]:pb-0' : 'flex flex-col gap-5', className)
  if (disabled !== undefined) {
    return (
      <fieldset disabled={disabled} className={classes}>
        {children}
      </fieldset>
    )
  }
  return <div className={classes}>{children}</div>
}

export interface FormFieldProps {
  layout?: FormLayout
  label?: ReactNode
  /** When provided, renders `<label htmlFor={htmlFor}>`; otherwise renders `<span id={labelId}>` so adjacent/non-label clicks never trigger right controls. */
  htmlFor?: string
  labelId?: string
  optionalLabel?: ReactNode
  required?: boolean
  /** Inline action/link or badge rendered alongside the label text. */
  labelExtra?: ReactNode
  description?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  align?: 'center' | 'start'
  controlAlign?: FormControlAlign
  controlWidth?: FormControlWidth
  className?: string
  labelClassName?: string
  controlClassName?: string
  children: ReactNode
}

const HORIZONTAL_COLS: Record<FormControlWidth, { label: string; control: string }> = {
  standard: { label: 'md:col-span-6 min-w-0', control: 'md:col-span-6 min-w-0 max-w-[340px] md:ml-auto w-full' },
  wide: { label: 'md:col-span-5 min-w-0', control: 'md:col-span-7 min-w-0 max-w-[460px] md:ml-auto w-full' },
  expanded: { label: 'md:col-span-4 min-w-0', control: 'md:col-span-8 min-w-0 max-w-[460px] md:ml-auto w-full' },
}

/**
 * Unified form field supporting stacked (`vertical`) editors and two-column (`horizontal`) settings rows.
 */
export function FormField({
  layout = 'vertical',
  label,
  htmlFor,
  labelId,
  optionalLabel,
  required = false,
  labelExtra,
  description,
  hint,
  error,
  align = 'center',
  controlAlign = 'stretch',
  controlWidth = 'standard',
  className,
  labelClassName,
  controlClassName,
  children,
}: FormFieldProps) {
  const labelTextClass = cn('text-xs font-semibold leading-snug text-ink', labelClassName)
  const labelNode = label ? (
    htmlFor ? (
      <label htmlFor={htmlFor} id={labelId} className={labelTextClass}>
        {label}
        {required ? (
          <span className="ml-0.5 text-fail" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
    ) : (
      <span id={labelId} className={labelTextClass}>
        {label}
        {required ? (
          <span className="ml-0.5 text-fail" aria-hidden="true">
            *
          </span>
        ) : null}
      </span>
    )
  ) : null

  const hasHeader = Boolean(labelNode || optionalLabel || labelExtra)

  if (layout === 'horizontal') {
    const cols = HORIZONTAL_COLS[controlWidth]
    return (
      <div
        data-slot="form-field"
        data-layout="horizontal"
        className={cn('grid grid-cols-1 md:grid-cols-12 gap-3 py-3.5', align === 'start' ? 'items-start' : 'items-center', className)}
      >
        <div className={cn(cols.label, align === 'start' && 'pt-1')}>
          {hasHeader ? (
            <div className="flex flex-wrap items-center gap-2">
              {labelNode}
              {optionalLabel ? <span className="text-[11px] font-normal text-ink-soft">{optionalLabel}</span> : null}
              {labelExtra}
            </div>
          ) : null}
          {description ? <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{description}</p> : null}
        </div>
        <div className={cn(cols.control, controlAlign === 'end' ? 'flex items-center md:justify-end gap-2' : 'flex flex-col gap-1.5', controlClassName)}>
          {children}
          {hint ? <p className="text-xs leading-relaxed text-ink-soft">{hint}</p> : null}
          {error ? (
            <p role="alert" className="text-xs text-fail">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div data-slot="form-field" data-layout="vertical" className={cn('flex min-w-0 flex-col gap-2', className)}>
      {hasHeader ? (
        <div className="flex flex-wrap items-center gap-2">
          {labelNode}
          {optionalLabel ? <span className="text-[11px] font-normal text-ink-soft">{optionalLabel}</span> : null}
          {labelExtra}
        </div>
      ) : null}
      {description ? <p className="-mt-1 text-xs leading-relaxed text-ink-soft">{description}</p> : null}
      <div className={cn('min-w-0', controlClassName)}>{children}</div>
      {hint ? <p className="text-xs leading-relaxed text-ink-soft">{hint}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-fail">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export interface FormActionsProps {
  className?: string
  children: ReactNode
}

/**
 * Consistent top-bordered footer bar for back/delete/save actions inside form cards.
 */
export function FormActions({ className, children }: FormActionsProps) {
  return (
    <div data-slot="form-actions" className={cn('flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-3', className)}>
      {children}
    </div>
  )
}
