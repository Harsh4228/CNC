import { Children, cloneElement, Fragment, isValidElement, useId, type ReactElement } from 'react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

interface FormFieldProps {
  label: string
  error?: string
  required?: boolean
  children: React.ReactNode
  className?: string
  hint?: string
  /** Optional element shown at the right of the label (e.g. a "Forgot password?" link) */
  labelAside?: React.ReactNode
}

/**
 * Label + control + hint / error. When the control is a single element, the label is tied to it (htmlFor / id)
 * and the hint or error is announced with it (aria-describedby, aria-invalid) — screen readers read the field's
 * name and what is wrong (WCAG 1.3.1, 3.3.1). A control that already has an id keeps it.
 */
export function FormField({ label, error, required, children, className, hint, labelAside }: FormFieldProps) {
  const autoId = useId()
  const only = Children.count(children) === 1 && isValidElement(children) && children.type !== Fragment
    ? (children as ReactElement<Record<string, unknown>>)
    : null
  const id = (only?.props.id as string | undefined) ?? (only ? `f${autoId}` : undefined)
  const messageId = error || hint ? `${id ?? autoId}-msg` : undefined
  const control = only
    ? cloneElement(only, {
      id,
      'aria-invalid': error ? true : only.props['aria-invalid'],
      'aria-describedby': [only.props['aria-describedby'], messageId].filter(Boolean).join(' ') || undefined,
      'aria-required': required || only.props['aria-required'],
    })
    : children

  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
          {required && <span className="ml-1 text-destructive" aria-hidden="true">*</span>}
        </Label>
        {labelAside}
      </div>
      {control}
      {hint && !error && <p id={messageId} className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p id={messageId} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
