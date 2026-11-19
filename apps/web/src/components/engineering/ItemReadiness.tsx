/**
 * "Make this part ready" at the top of the item page: drawing → details → dimensions → approve drawing → routing →
 * approve routing → setups & NC programs → released. Each step is done when its data exists (API
 * engineering/items/:id/readiness). One line when everything is done; otherwise the next step with what to do and
 * the button that opens its tab, the done steps as small green chips. Optional steps (NC) never block release.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronDown, CircleDashed } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Tab = 'drawings' | 'details' | 'dimensions' | 'routing'
interface Step { key: string; label: string; done: boolean; optional?: boolean; detail: string; todo: string | null; tab: Tab }
interface Readiness { steps: Step[]; released: boolean }

export function ItemReadiness({ itemId, onOpenTab }: { itemId: string; onOpenTab: (tab: Tab) => void }) {
  const [open, setOpen] = useState(false)
  const { data } = useQuery({
    // Every screen that changes the drawing, dimensions, routing or NC refreshes 'item-flow-status' for the item
    queryKey: ['item-flow-status', itemId, 'readiness'],
    queryFn: () => api.get<Readiness>(`/engineering/items/${itemId}/readiness`).then(r => r.data),
    staleTime: 30_000,
  })
  if (!data) return null

  const required = data.steps.filter(s => !s.optional)
  const doneCount = required.filter(s => s.done).length
  const next = data.steps.find(s => !s.done && !s.optional) ?? data.steps.find(s => !s.done)
  const numberOf = (s: Step) => data.steps.indexOf(s) + 1

  return (
    <section aria-label="Make this part ready" className={cn('rounded-xl border p-3', data.released && !next ? 'border-emerald-200 bg-emerald-50/50' : 'bg-card')}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="flex w-full items-center gap-3 text-left">
        <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-semibold',
          doneCount === required.length ? 'bg-emerald-600 text-white' : 'bg-primary text-primary-foreground')}>
          {doneCount === required.length ? <Check className="h-4 w-4" /> : doneCount}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">
            {data.released ? 'Part is ready — released for quotes and production' : 'Make this part ready'}
            <span className="ml-2 text-xs font-normal text-muted-foreground">{doneCount} of {required.length} steps done</span>
          </span>
          {!open && next && <span className="block truncate text-xs text-muted-foreground">Next: {next.label} — {next.todo ?? next.detail}</span>}
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      {/* The step to do now: what, and the one button that opens it */}
      {next && !open && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg border-2 border-primary/30 bg-primary/5 px-3 py-2 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-sm"><b>{numberOf(next)}. {next.label}</b>{next.optional && <span className="ml-1 text-xs text-muted-foreground">(optional)</span>} — {next.todo}</p>
          <Button size="sm" className="shrink-0" onClick={() => onOpenTab(next.tab)}>Go <ArrowRight className="ml-1 h-4 w-4" /></Button>
        </div>
      )}

      {/* Done steps as chips when folded; every step when open */}
      {!open ? (
        data.steps.some(s => s.done) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.steps.filter(s => s.done).map(s => (
              <span key={s.key} className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-2xs font-medium text-emerald-800">
                <Check className="h-3 w-3" />{s.label}
              </span>
            ))}
          </div>
        )
      ) : (
        <ol className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {data.steps.map(s => (
            <li key={s.key}>
              <button type="button" onClick={() => onOpenTab(s.tab)}
                className={cn('flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left text-sm hover:bg-muted/40',
                  s.done ? 'border-emerald-200 bg-emerald-50/60' : s.key === next?.key ? 'border-primary/40' : '')}>
                {s.done
                  ? <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="h-3 w-3" /></span>
                  : s.optional
                    ? <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                    : <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-2xs font-semibold text-muted-foreground">{numberOf(s)}</span>}
                <span className="min-w-0">
                  <span className="block font-medium">{numberOf(s)}. {s.label}{s.optional && <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>}</span>
                  <span className={cn('block text-xs', s.done ? 'text-emerald-800' : 'text-muted-foreground')}>{s.done ? s.detail : s.todo ?? s.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
