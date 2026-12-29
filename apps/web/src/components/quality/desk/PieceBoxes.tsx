import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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

/** One line of a piece's right-click menu; `children` makes it a sub-menu (e.g. the setups to move to) */
export type PieceMenuEntry =
  | { label: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; onSelect?: () => void; children?: PieceMenuEntry[] }
  | 'separator'

function MenuEntries({ entries }: { entries: PieceMenuEntry[] }) {
  return (
    <>
      {entries.map((e, i) => e === 'separator'
        ? <DropdownMenuSeparator key={`s${i}`} />
        : e.children
          ? (
            <DropdownMenuSub key={e.label}>
              <DropdownMenuSubTrigger disabled={e.disabled}>{e.icon}{e.label}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent><MenuEntries entries={e.children} /></DropdownMenuSubContent>
            </DropdownMenuSub>
          )
          : (
            <DropdownMenuItem key={e.label} disabled={e.disabled} className={cn(e.danger && 'text-destructive focus:text-destructive')} onSelect={() => e.onSelect?.()}>
              {e.icon}{e.label}
            </DropdownMenuItem>
          ))}
    </>
  )
}

/**
 * Every piece as a box: its number, its colour from its status, a red dot when a reading is out of limits.
 * Click opens the piece; while selecting, a click ticks it instead. Right-click (or long-press) a piece for its menu.
 */
export function PieceBoxes({ items, selecting, selected, onOpen, onToggle, size = 'md', menu }: {
  items: Box[]; selecting: boolean; selected: Set<string>; onOpen: (id: string) => void; onToggle: (id: string) => void; size?: 'sm' | 'md'
  /** What the right-click menu of a piece offers; none = no menu */
  menu?: (id: string) => PieceMenuEntry[]
}) {
  const [at, setAt] = useState<{ id: string; x: number; y: number } | null>(null)
  const entries = at && menu ? menu(at.id) : []
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((b) => (
        <button
          key={b.id} type="button" title={b.title}
          aria-pressed={selecting ? selected.has(b.id) : undefined}
          onClick={() => (selecting ? onToggle(b.id) : onOpen(b.id))}
          onContextMenu={menu ? (e) => { e.preventDefault(); setAt({ id: b.id, x: e.clientX, y: e.clientY }) } : undefined}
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
      {at && entries.length > 0 && (
        <DropdownMenu open onOpenChange={(o) => { if (!o) setAt(null) }}>
          <DropdownMenuTrigger asChild><span aria-hidden className="pointer-events-none fixed h-px w-px" style={{ left: at.x, top: at.y }} /></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-52"><MenuEntries entries={entries} /></DropdownMenuContent>
        </DropdownMenu>
      )}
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
      <span>Right-click a piece for its menu</span>
    </div>
  )
}
