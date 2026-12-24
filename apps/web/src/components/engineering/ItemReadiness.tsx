/**
 * "Make this part ready" as a small progress ring next to the item's title (5/7); click → the steps in a panel: drawing → details → dimensions → approve drawing → routing →
 * approve routing → setups & NC programs → released. Each step is done when its data exists (API
 * engineering/items/:id/readiness). One line when everything is done; otherwise the next step with what to do and
 * the button that opens its tab, the done steps as small green chips. Optional steps (NC) never block release.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, CircleDashed } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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

  const allDone = doneCount === required.length
  const pct = required.length ? doneCount / required.length : 1
  // A chip with a small progress ring and "5 of 7 steps" next to the title; the steps open in a panel under it
  const R = 7.5, C = 2 * Math.PI * R
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Make this part ready: ${doneCount} of ${required.length} steps done`}
          title={allDone ? (data.released ? 'Part is ready — released' : 'All steps done') : `Make this part ready — next: ${next?.label ?? ''}`}
          className={cn('inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border pl-1.5 pr-2.5 text-xs font-medium transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            allDone ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-border bg-background text-foreground')}>
          {allDone
            ? <Check className="h-4 w-4 text-emerald-600" aria-hidden />
            : <svg viewBox="0 0 18 18" className="h-[18px] w-[18px] shrink-0 -rotate-90" aria-hidden>
                <circle cx="9" cy="9" r={R} fill="none" strokeWidth="2.5" className="stroke-muted" />
                <circle cx="9" cy="9" r={R} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)}
                  className="stroke-primary" />
              </svg>}
          <span className="tabular-nums">{allDone ? 'Ready' : `${doneCount} of ${required.length} steps`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(92vw,30rem)] p-3">
        <p className="text-sm font-semibold">
          {data.released ? 'Part is ready — released for quotes and production' : 'Make this part ready'}
          <span className="ml-2 text-xs font-normal text-muted-foreground">{doneCount} of {required.length} steps done</span>
        </p>
        {/* The step to do now and the one button that opens it */}
        {next && (
          <div className="mt-2 flex items-center gap-2 rounded-lg border-2 border-primary/30 bg-primary/5 px-3 py-2">
            <p className="min-w-0 flex-1 text-sm"><b>{numberOf(next)}. {next.label}</b>{next.optional && <span className="ml-1 text-xs text-muted-foreground">(optional)</span>} — {next.todo}</p>
            <Button size="sm" className="shrink-0" onClick={() => { setOpen(false); onOpenTab(next.tab) }}>Go <ArrowRight className="ml-1 h-4 w-4" /></Button>
          </div>
        )}
        <ol className="mt-2 space-y-1">
          {data.steps.map(s => (
            <li key={s.key}>
              <button type="button" onClick={() => { setOpen(false); onOpenTab(s.tab) }}
                className={cn('flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60', s.key === next?.key && 'bg-primary/5')}>
                {s.done
                  ? <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="h-3 w-3" /></span>
                  : s.optional
                    ? <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                    : <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-2xs font-semibold text-muted-foreground">{numberOf(s)}</span>}
                <span className="min-w-0">
                  <span className="block font-medium">{s.label}{s.optional && <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>}</span>
                  <span className={cn('block text-xs', s.done ? 'text-emerald-800' : 'text-muted-foreground')}>{s.done ? s.detail : s.todo ?? s.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  )
}
