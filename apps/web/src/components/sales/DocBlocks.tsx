// Layout blocks shared by the sales and dispatch documents (quotation, order, invoice, portal):
// a row of summary tiles, a titled section with a one-line hint, a label / value list, and a row-action menu
// (one visible action, the rest in a "More" menu so a table row never shows a wall of buttons).
import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/** One headline number or status; the value wraps instead of overflowing. */
export function StatTile({ label, children, hint, tone }: { label: string; children: ReactNode; hint?: ReactNode; tone?: 'default' | 'danger' | 'good' }) {
  return (
    <Card className="min-w-0">
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className={cn('mt-1 min-w-0 break-words text-lg font-bold leading-tight tabular-nums', tone === 'danger' && 'text-destructive', tone === 'good' && 'text-emerald-600')}>{children}</div>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  )
}

/** Two columns on a tablet, four on a wide screen: never four squeezed tiles on a small one. */
export function StatTileRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
}

/** A titled block with an optional one-line hint and one optional action on the right. */
export function Section({ title, hint, action, children, className }: { title: string; hint?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-xl border bg-card', className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </header>
      <div className="min-w-0 p-4">{children}</div>
    </section>
  )
}

/** Label / value pairs: the label is small and grey, the value wraps. */
export function Facts({ children }: { children: ReactNode }) {
  return <dl className="space-y-2.5 text-sm">{children}</dl>
}
export function Fact({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words text-right font-medium', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

export interface MenuAction { label: string; onSelect: () => void; icon?: ReactNode; danger?: boolean; hidden?: boolean }

/** The "More" menu for secondary actions of a page header or a table row. */
export function MoreMenu({ actions, label = 'More', iconOnly }: { actions: MenuAction[]; label?: string; iconOnly?: boolean }) {
  const shown = actions.filter((a) => !a.hidden)
  if (!shown.length) return null
  const firstDanger = shown.findIndex((a) => a.danger)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={iconOnly ? 'sm' : 'default'} aria-label={iconOnly ? `${label} actions` : undefined} onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal className="h-4 w-4" />{!iconOnly && <span className="ml-2">{label}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {shown.map((a, i) => (
          <span key={a.label}>
            {i === firstDanger && i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={a.onSelect} className={cn('gap-2', a.danger && 'text-destructive focus:text-destructive')}>{a.icon}{a.label}</DropdownMenuItem>
          </span>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
