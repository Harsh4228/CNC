import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Adds or edits one line right on the document (quotation, order, PO, RFQ) instead of in a popup: the line's
 * fields, an optional side column (price build-up) and one Cancel / Save pair. Enter saves.
 */
export function LineEntryPanel({ title, hint, onCancel, onSave, saving, saveLabel = 'Save line', saveDisabled, footerAside, aside, flush, children, className }: {
  title: string
  hint?: string
  onCancel: () => void
  onSave: (e: React.FormEvent<HTMLFormElement>) => void
  saving?: boolean
  saveLabel?: string
  saveDisabled?: boolean
  /** Left of the buttons: the line total, a warning… */
  footerAside?: ReactNode
  /** A column at the right of the fields on wide screens (e.g. the price build-up) */
  aside?: ReactNode
  /** The children bring their own parts and padding (split by lines, like a form card) */
  flush?: boolean
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLFormElement>(null)
  // Bring the panel into view when it opens (it may open below a long table)
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [])
  return (
    <form ref={ref} onSubmit={onSave} aria-label={title}
      className={cn('overflow-hidden rounded-lg border border-primary/40 bg-card shadow-sm ring-1 ring-primary/10', className)}>
      <header className="flex items-start justify-between gap-3 border-b bg-primary/[0.04] px-4 py-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <Button type="button" variant="ghost" size="icon" className="-mr-2 h-8 w-8" onClick={onCancel} aria-label="Close">
          <X className="h-4 w-4" />
        </Button>
      </header>
      {flush ? (
        <div className={cn(aside && 'grid lg:grid-cols-[minmax(0,1fr)_320px]')}>
          <div className="min-w-0">{children}</div>
          {aside && <div className="min-w-0 border-t bg-muted/20 p-4 lg:border-l lg:border-t-0">{aside}</div>}
        </div>
      ) : (
        <div className={cn('p-4', aside && 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]')}>
          <div className="min-w-0 space-y-4">{children}</div>
          {aside && <div className="min-w-0">{aside}</div>}
        </div>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/30 px-4 py-2.5">
        <div className="min-w-0 text-sm">{footerAside}</div>
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button type="submit" disabled={saving || saveDisabled}>{saving ? 'Saving…' : saveLabel}</Button>
        </div>
      </footer>
    </form>
  )
}

/** A small caption over a group of fields inside the panel */
export function LineGroup({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-xs font-medium text-muted-foreground">{title}</legend>
      <div className={cn('grid grid-cols-2 gap-x-3 gap-y-3', className)}>{children}</div>
    </fieldset>
  )
}

/** One row of a price build-up: label left, amount right */
export function BuildUpRow({ label, value, strong, muted }: { label: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 py-1 text-sm', strong && 'font-semibold', muted && 'text-muted-foreground')}>
      <dt className="min-w-0">{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  )
}
