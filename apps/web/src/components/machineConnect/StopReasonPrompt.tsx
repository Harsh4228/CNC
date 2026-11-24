// Tablet: "Why did the machine stop?" (docs/machine-connection.md). The machine reported a stop and nobody gave a
// reason within the company's limit, so the server recorded downtime "Reason not given" — this asks the operator
// signed in at that machine, with the company's own stop reasons (Admin → Settings), big buttons, two taps.
// Shown over every operator screen (OperatorLayout); only for companies with the machine connection.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertOctagon, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { machineConnectApi, shopfloorApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { cn } from '@/lib/utils'
import type { DowntimeReason } from '@/types/production'
import { errMsg } from '@/components/shopfloor/task/taskUi'

export function StopReasonPrompt({ machineId }: { machineId: string }) {
  const qc = useQueryClient()
  const key = ['stops-needing-reason', machineId]
  const { data: stops = [] } = useQuery({
    queryKey: key,
    queryFn: () => machineConnectApi.stopsNeedingReason(machineId),
    // Live events bring it at once; the slow poll covers a tablet that missed one
    refetchInterval: 60_000,
  })
  useLiveEvents(['stop-reason-needed', 'stop-reason-given'], (_e, d) => {
    if (!d.machineId || d.machineId === machineId) void qc.invalidateQueries({ queryKey: key })
  })
  const { data: reasons = [] } = useQuery({ queryKey: ['stop-reasons'], queryFn: shopfloorApi.getStopReasons, staleTime: 5 * 60_000 })
  const choices = reasons.filter((r) => r.use !== 'STOP' && r.category !== 'NOT_GIVEN')

  const stop = stops[0]
  const [picked, setPicked] = useState<{ label: string; category: DowntimeReason } | null>(null)
  const [notes, setNotes] = useState('')
  const save = useMutation({
    mutationFn: (v: { downtimeId: string; label: string; category: DowntimeReason }) => machineConnectApi.giveStopReason(v.downtimeId, {
      reason: v.category,
      notes: [v.label, notes.trim()].filter(Boolean).join(' — '),
    }),
    onSuccess: (r) => {
      toast({ title: r.ticketRaised ? 'Reason saved — maintenance ticket raised' : 'Reason saved' })
      setPicked(null)
      setNotes('')
      void qc.invalidateQueries({ queryKey: key })
    },
    onError: (e) => {
      toast({ title: 'Reason not saved', description: errMsg(e), variant: 'destructive' })
      void qc.invalidateQueries({ queryKey: key })
    },
  })

  if (!stop) return null
  const since = new Date(stop.startTime)
  const alarm = [stop.alarmCode, stop.alarmText].filter(Boolean).join(' — ')
  return (
    <Modal
      open
      // The question stays until it is answered: closing it would only bring it back on the next refresh
      onOpenChange={() => undefined}
      size="md"
      title="The machine stopped — why?"
      description={`Stopped at ${since.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${stop.endTime ? `, running again since ${new Date(stop.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.${stops.length > 1 ? ` ${stops.length - 1} more stop(s) after this one.` : ''}`}
      footer={
        <Button className="h-12 w-full px-6 text-base sm:w-auto" disabled={!picked || save.isPending}
          onClick={() => { if (picked) save.mutate({ downtimeId: stop.id, ...picked }) }}>
          {save.isPending ? 'Saving…' : 'Save reason'}
        </Button>
      }
    >
      <div className="space-y-4">
        {alarm && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>The machine showed an alarm: <b>{alarm}</b></span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          {choices.map((r) => {
            const on = picked?.label === r.label
            const breakdown = r.category === 'BREAKDOWN'
            return (
              <button key={r.label} type="button" onClick={() => setPicked({ label: r.label, category: r.category })}
                aria-pressed={on}
                className={cn('min-h-14 rounded-xl border-2 px-2 text-sm font-semibold transition-colors',
                  on
                    ? breakdown ? 'border-red-500 bg-red-600 text-white' : 'border-amber-500 bg-amber-50 text-amber-900'
                    : breakdown ? 'border-red-200 text-red-700 hover:border-red-400 hover:bg-red-50' : 'border-slate-200 text-slate-700 hover:border-slate-400')}>
                {r.label}
              </button>
            )
          })}
        </div>
        {picked?.category === 'BREAKDOWN' && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            A maintenance ticket is raised for this machine, unless the alarm already raised one.
          </div>
        )}
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Details (optional)" rows={2} className="text-base" maxLength={400} />
      </div>
    </Modal>
  )
}
