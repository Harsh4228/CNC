// Big coloured tiles for the key quantities of a document (ordered / received / pending / now / left).
// Local to the stores, procurement, tool room and scrap screens; one look everywhere.
import { cn } from '@/lib/utils'

export type TileTone = 'neutral' | 'blue' | 'green' | 'amber' | 'red'

const TONE: Record<TileTone, string> = {
  neutral: 'border-border bg-card',
  blue: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100',
  amber: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
  red: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100',
}

export interface StatTileProps {
  label: string
  value: React.ReactNode
  /** One short line under the number (unit, date, tax ...) */
  sub?: React.ReactNode
  tone?: TileTone
}

export function StatTile({ label, value, sub, tone = 'neutral' }: StatTileProps) {
  return (
    <div className={cn('min-w-0 rounded-lg border px-4 py-3', TONE[tone])}>
      <p className="truncate text-xs font-medium uppercase tracking-wide opacity-75" title={label}>{label}</p>
      <div className="mt-1 min-w-0 truncate text-2xl font-bold tabular-nums leading-tight">{value}</div>
      {sub != null && <p className="mt-0.5 truncate text-xs opacity-75">{sub}</p>}
    </div>
  )
}

/** A row of tiles: 2 across on a phone, 4 across from tablet width, never wider than the page */
export function StatTiles({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-3 md:grid-cols-4', className)}>{children}</div>
}

/** A titled block of a form or detail page: heading, one-line hint, then the fields */
export function Section({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border bg-card', className)}>
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </header>
      <div className="min-w-0 p-4">{children}</div>
    </section>
  )
}

/** Label and value on one line; long values wrap instead of overflowing the card */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right font-medium">{children}</span>
    </div>
  )
}

/** Buttons stay in view at the bottom of a long form */
export function StickyActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 mt-4 flex flex-wrap items-center justify-end gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
      {children}
    </div>
  )
}
