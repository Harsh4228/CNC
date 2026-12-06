// Operator shift report → an hour with time not booked: a supervisor books afterwards why the machine stood (breakdown,
// no material, power cut…), on which machine, from when to when. It is saved as that operator's downtime, so the hour
// counts it as PTO (stopped with a reason) instead of lost.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import api from '@/lib/api/client'
import { apiMessage } from '@/lib/errors'

const REASONS: [string, string][] = [
  ['BREAKDOWN', 'Machine breakdown'], ['NO_MATERIAL', 'No material'], ['POWER_CUT', 'Power cut'], ['CHANGEOVER', 'Changeover'],
  ['WAITING_INSPECTION', 'Waiting for inspection'], ['PLANNED_MAINTENANCE', 'Maintenance'], ['URGENT_JOB', 'Urgent job'], ['NO_OPERATOR', 'No operator'], ['OTHER', 'Other'],
]
/** ISO instant → the plant's wall clock as HH:MM (24 h, for the time inputs) */
const hhmm = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false })
/** Minutes since midnight on the plant's clock */
const wallMin = (ms: number, tz: string) => { const [h, m] = hhmm(new Date(ms).toISOString(), tz).split(':').map(Number); return h * 60 + m }

export interface BookStopSlot { start: string; end: string; lostMin: number }

export function BookStopDialog({ slot, operatorId, shiftId, tz, onClose }: {
  slot: BookStopSlot | null; operatorId: string; shiftId: string; tz: string; onClose: () => void
}) {
  const qc = useQueryClient()
  const [machineId, setMachineId] = useState('')
  const [reason, setReason] = useState('BREAKDOWN')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  // Starts from the hour itself
  const f = from || (slot ? hhmm(slot.start, tz) : '')
  const t = to || (slot ? hhmm(slot.end, tz) : '')
  /** HH:MM near this hour → the instant (the slot's start moved by the difference on the wall clock) */
  const at = (hm: string) => {
    const base = new Date(slot!.start).getTime()
    const [h, m] = hm.split(':').map(Number)
    return new Date(base + ((h * 60 + m) - wallMin(base, tz)) * 60_000)
  }
  const save = useMutation({
    mutationFn: () => api.post('/shopfloor/downtime', {
      machineId, operatorId, shiftId, reasonCategory: reason, startTime: at(f).toISOString(), endTime: at(t).toISOString(),
      description: note.trim() || 'Booked afterwards from the operator shift report',
    }),
    onSuccess: () => {
      toast({ title: 'Stop booked', description: 'The hour now counts it as stopped with a reason (PTO), not lost.' })
      void qc.invalidateQueries({ queryKey: ['operator-shift-report'] })
      setFrom(''); setTo(''); setNote(''); onClose()
    },
    onError: (e: unknown) => toast({ title: 'Could not book the stop', description: apiMessage(e), variant: 'destructive' }),
  })
  const valid = !!machineId && /^\d\d:\d\d$/.test(f) && /^\d\d:\d\d$/.test(t) && f < t
  return (
    <Modal open={!!slot} onOpenChange={(o) => { if (!o) onClose() }} title="Book why the time was lost"
      description={slot ? `${hhmm(slot.start, tz)}–${hhmm(slot.end, tz)} · ${slot.lostMin} min not booked` : ''}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Book stop'}</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Machine" required className="sm:col-span-2"><MachineCombobox value={machineId} onChange={setMachineId} /></FormField>
        <FormField label="Reason" required className="sm:col-span-2">
          <select aria-label="Reason" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </FormField>
        <FormField label="From" required><Input type="time" value={f} onChange={(e) => setFrom(e.target.value)} /></FormField>
        <FormField label="To" required><Input type="time" value={t} onChange={(e) => setTo(e.target.value)} /></FormField>
        <FormField label="Note" className="sm:col-span-2"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. spindle alarm, waited for maintenance" /></FormField>
      </div>
    </Modal>
  )
}
