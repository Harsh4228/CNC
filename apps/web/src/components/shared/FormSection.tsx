import type { ReactNode } from 'react'
import { Hash } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * The card of a create form (same look as Receive Goods): an optional strip on top with the number the document
 * will get, then one or more parts split by a line. Put the fields of each part in a grid.
 */
export function FormSection({ label, strip, children, className }: { label: string; strip?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={label} className={cn('overflow-hidden rounded-lg border bg-card shadow-sm', className)}>
      {strip && <div className="border-b bg-muted/30 px-4 py-2.5">{strip}</div>}
      <div className="divide-y">{children}</div>
    </section>
  )
}

/** One part of a FormSection: a small caption (optional) over a grid of fields */
export function FormSectionPart({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div className="p-4">
      {title && <p className="mb-3 text-xs font-medium text-muted-foreground">{title}</p>}
      <div className={cn('grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2', className)}>{children}</div>
    </div>
  )
}

/** The number this document gets, shown in the strip ("Given when you save": someone saving first takes it) */
export function NextNumber({ label, value, loading, failed, note = 'Given when you save' }: { label: string; value?: string; loading?: boolean; failed?: boolean; note?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="flex items-center gap-2" aria-live="polite">
        <Hash className="h-4 w-4 text-muted-foreground" aria-hidden />
        {label}: <span className="font-mono font-semibold">{value ?? (failed ? '—' : loading ? '…' : '—')}</span>
      </p>
      <span className="text-xs text-muted-foreground">{note}</span>
    </div>
  )
}

/** The title row above a lines table: what the lines are, a hint, and the one Add line button */
export function LinesHeader({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {action}
    </div>
  )
}

/** Classes for a lines table, so every form's table looks the same */
export const linesTable = {
  wrap: 'overflow-x-auto rounded-lg border bg-card shadow-sm',
  table: 'w-full border-collapse text-sm',
  headRow: 'border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground',
  th: 'px-2 py-2 font-medium',
  td: 'px-2 py-2 align-top',
  footRow: 'border-t-2 bg-muted/40 align-top text-sm font-semibold',
  ft: 'px-2 py-2.5',
}
