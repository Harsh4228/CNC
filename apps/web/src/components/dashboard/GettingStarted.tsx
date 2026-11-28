// Dashboard header: a small "Getting started" button with the progress (e.g. 5/12). It opens a panel with the
// workspace set-up steps and the first-week steps; ✕, Esc or a click anywhere else closes it. Gone once both
// lists are done, and for users who cannot change company settings.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Rocket, X } from 'lucide-react'
import api from '@/lib/api'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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
      {/* modal: a click outside only closes the panel (it does not also press what is under it) */}
      <Popover open={open} onOpenChange={setOpen} modal>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="gap-2" aria-label={`Getting started: ${done} of ${total} steps done`}>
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
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(30rem,calc(100vw-1rem))] p-0">
          <div className="sticky top-0 z-10 border-b bg-popover px-4 pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Getting started</p>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
            {setup && firstWeek && (
              <div className="mt-2 flex gap-4 text-sm" role="tablist">
                {([['setup', 'Set up', setup], ['first-week', 'First week', firstWeek]] as const).map(([key, label, d]) => (
                  <button key={key} type="button" role="tab" aria-selected={shownTab === key} onClick={() => setTab(key)}
                    className={cn('-mb-px border-b-2 pb-2 font-medium', shownTab === key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                    {label} <span className="tabular-nums text-xs">{d.done}/{d.total}</span>
                  </button>
                ))}
              </div>
            )}
            {!(setup && firstWeek) && <div className="h-3" />}
          </div>
          <div className="p-4">
            {shownTab === 'setup' && setup ? (
              setupLeft ? <SetupChecklistView data={setup} bare />
                : <p className="py-6 text-center text-sm text-emerald-700">Your workspace is set up.</p>
            ) : firstWeek ? (
              <FirstWeekView data={firstWeek} busy={load.isPending || remove.isPending}
                onLoadSample={() => load.mutate()}
                onRemoveSample={() => { setOpen(false); setConfirmRemove(true) }} />
            ) : null}
          </div>
        </PopoverContent>
      </Popover>

      {/* Outside the panel: the panel closes when the dialog takes the focus */}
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
