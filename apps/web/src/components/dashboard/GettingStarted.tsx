// Dashboard header: a small "Getting started" button with the progress (e.g. 5/12). It opens a window with the
// workspace set-up steps and the first-week steps — moved and resized like a window; ✕, Esc or a click outside closes it. Gone once both
// lists are done, and for users who cannot change company settings.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Rocket } from 'lucide-react'
import api from '@/lib/api'
import { MovableWindow } from '@/components/shared/MovableWindow'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { SetupChecklistView, useSetupStatus } from './SetupChecklist'
import { FirstWeekView, useFirstWeek } from './FirstWeekChecklist'

type Tab = 'setup' | 'first-week'
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong — try again'

export function GettingStarted() {
  const qc = useQueryClient()
  const setup = useSetupStatus()
  const firstWeek = useFirstWeek()
  const [open, setOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const setupLeft = !!setup && setup.done < setup.total
  const weekLeft = !!firstWeek && firstWeek.done < firstWeek.total
  // The set-up comes first; the first week once the workspace is ready
  const [tab, setTab] = useState<Tab | null>(null)
  const shownTab: Tab = tab ?? (setupLeft ? 'setup' : 'first-week')

  const refresh = () => { for (const k of ['first-week', 'setup-status']) void qc.invalidateQueries({ queryKey: [k] }) }
  const load = useMutation({
    mutationFn: () => api.post('/admin/sample-data', {}).then((r) => r.data),
    onSuccess: () => { toast({ title: 'Sample data loaded', description: 'Machines, a customer, materials and an item with a routing — all marked (sample).' }); refresh() },
    onError: (e) => toast({ title: 'Not loaded', description: errText(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => api.delete<{ removed: number; deactivated: number }>('/admin/sample-data').then((r) => r.data),
    onSuccess: (r) => {
      setConfirmRemove(false)
      toast({ title: 'Sample data removed', description: r.deactivated ? `${r.deactivated} record(s) already used by your work were switched off instead.` : undefined })
      refresh()
    },
    onError: (e) => toast({ title: 'Not removed', description: errText(e), variant: 'destructive' }),
  })

  if (!setupLeft && !weekLeft) return null
  const done = (setup?.done ?? 0) + (firstWeek?.done ?? 0)
  const total = (setup?.total ?? 0) + (firstWeek?.total ?? 0)
  const pct = total ? done / total : 0
  // Progress ring around the icon
  const R = 9
  const C = 2 * Math.PI * R

  return (
    <>
      <Button variant="outline" size="sm" className="gap-2" onClick={() => setOpen(o => !o)} aria-expanded={open}
        aria-label={`Getting started: ${done} of ${total} steps done`}>
        <span className="relative grid h-6 w-6 place-items-center">
          <svg viewBox="0 0 24 24" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="12" cy="12" r={R} fill="none" strokeWidth="2.5" className="stroke-muted" />
            <circle cx="12" cy="12" r={R} fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-primary"
              strokeDasharray={C} strokeDashoffset={C * (1 - pct)} />
          </svg>
          <Rocket className="h-3 w-3 text-primary" />
        </span>
        <span className="hidden sm:inline">Getting started</span>
        <span className="tabular-nums text-muted-foreground">{done}/{total}</span>
      </Button>

      {/* A window: drag by its title bar, resize from any edge or corner, fill the screen; remembers its place */}
      <MovableWindow open={open} onClose={() => setOpen(false)} storageKey="getting-started.window"
        title="Getting started"
        defaultBox={() => {
          const w = Math.min(480, window.innerWidth - 16)
          return { w, h: Math.min(620, window.innerHeight - 96), x: window.innerWidth - w - 24, y: 72 }
        }}
        headerExtra={setup && firstWeek ? (
          <div className="flex gap-4 text-sm" role="tablist">
            {([['setup', 'Set up', setup], ['first-week', 'First week', firstWeek]] as const).map(([key, label, d]) => (
              <button key={key} type="button" role="tab" aria-selected={shownTab === key} onClick={() => setTab(key)}
                className={cn('-mb-px border-b-2 pb-2 font-medium', shownTab === key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                {label} <span className="tabular-nums text-xs">{d.done}/{d.total}</span>
              </button>
            ))}
          </div>
        ) : undefined}>
        {shownTab === 'setup' && setup ? (
          setupLeft ? <SetupChecklistView data={setup} bare />
            : <p className="py-6 text-center text-sm text-emerald-700">Your workspace is set up.</p>
        ) : firstWeek ? (
          <FirstWeekView data={firstWeek} busy={load.isPending || remove.isPending}
            onLoadSample={() => load.mutate()}
            onRemoveSample={() => { setOpen(false); setConfirmRemove(true) }} />
        ) : null}
      </MovableWindow>

      {/* Outside the window: it closes when the dialog opens */}
      <Modal open={confirmRemove} onOpenChange={setConfirmRemove} size="sm" title="Remove the sample data?"
        footer={<>
          <Button variant="outline" onClick={() => setConfirmRemove(false)} disabled={remove.isPending}>Keep it</Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>Remove sample data</Button>
        </>}>
        <p className="text-sm">The machines, customer, vendor, materials, operations and item marked “(sample)” are removed. Any of them your own work already uses are switched off instead, so that work stays correct.</p>
      </Modal>
    </>
  )
}
