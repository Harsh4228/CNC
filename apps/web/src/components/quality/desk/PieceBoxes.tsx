import { cn } from '@/lib/utils'
import { statusTone } from '@/components/shared/StatusBadge'

export interface Box {
  id: string
  /** The big text: the piece number */
  label: string | number
  /** A status key of StatusBadge: gives the colour */
  tone: string
  /** Small second line, e.g. "2 NG" */
  sub?: string
  /** A reading is out of limits */
  flag?: boolean
  title?: string
}

/**
 * Every piece as a box: its number, its colour from its status, a red dot when a reading is out of limits.
 * Click opens the piece; while selecting, a click ticks it instead.
 */
export function PieceBoxes({ items, selecting, selected, onOpen, onToggle, size = 'md' }: {
  items: Box[]; selecting: boolean; selected: Set<string>; onOpen: (id: string) => void; onToggle: (id: string) => void; size?: 'sm' | 'md'
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((b) => (
        <button
          key={b.id} type="button" title={b.title}
          aria-pressed={selecting ? selected.has(b.id) : undefined}
          onClick={() => (selecting ? onToggle(b.id) : onOpen(b.id))}
          className={cn(
            'relative flex shrink-0 flex-col items-center justify-center rounded-md border font-semibold tabular-nums transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            size === 'md' ? 'h-14 w-16 text-sm' : 'h-9 w-11 text-xs',
            statusTone(b.tone),
            selected.has(b.id) && 'ring-2 ring-primary ring-offset-1',
          )}
        >
          <span>{b.label}</span>
          {b.sub && size === 'md' && <span className="text-[11px] font-medium leading-none opacity-80">{b.sub}</span>}
          {b.flag && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-destructive" aria-label="A reading is out of limits" />}
        </button>
      ))}
    </div>
  )
}

/** What the box colours mean */
export function BoxLegend({ items }: { items: { tone: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5"><span className={cn('h-3 w-3 rounded-sm border', statusTone(i.tone))} />{i.label}</span>
      ))}
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-destructive" />a reading is out of limits</span>
    </div>
  )
}
