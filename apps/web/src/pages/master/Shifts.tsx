import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'

interface ShiftRow {
  id: string
  name: string
  startTime: string
  endTime: string
  breakMinutes: number
  breakStart: string | null
  breakEnd: string | null
  isActive: boolean
}

const hm = (t: string | null | undefined) => (t ? t.slice(0, 5) : '')
const minutesOf = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
/** Length of a break window in minutes; an end before the start means it runs past midnight */
const breakLength = (start: string, end: string) => (minutesOf(end) - minutesOf(start) + 1440) % 1440
/** Shift length in minutes; an end not after the start means the shift ends the next day */
const shiftLength = (start: string, end: string) => { const d = (minutesOf(end) - minutesOf(start) + 1440) % 1440; return d === 0 ? 1440 : d }

const errText = (e: unknown) => {
  const x = e as { response?: { data?: { message?: string; errors?: { message?: string }[] } }; message?: string }
  return x.response?.data?.errors?.[0]?.message ?? x.response?.data?.message ?? x.message ?? 'Something went wrong'
}

/** Master Data → Shifts: when each shift starts and ends, and its scheduled break (used by the shift reports). */
export default function Shifts() {
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const mayEdit = canEdit('master/shifts')
  const [editing, setEditing] = useState<ShiftRow | 'new' | null>(null)
  const del = usePermanentDelete('shifts')

  const { data, error: tableReadError0, refetch: retryReadTable0 } = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts: ShiftRow[] = Array.isArray(data) ? data : (data as { items?: ShiftRow[] } | undefined)?.items ?? []

  return (
    <div>
      {del.dialog}
      <PageHeader title="Shifts" description="The shifts of the plant and the scheduled break of each. The shift reports use these times."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Shifts' }]}
        actions={mayEdit ? <Button onClick={() => setEditing('new')}><Plus className="mr-2 h-4 w-4" />Add shift</Button> : undefined} />
      <DataTable<NonNullable<typeof shifts>[number], unknown> {...del.tableProps} toolbar={del.button} error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-shifts-detail-1" data={shifts ?? []} columns={[
          {
              id: 'name', header: "Name", accessorFn: (s) => s?.name, cell: ({ row }) => {
                  const s = row.original;
                  return <div className="font-medium">{s.name}</div>;
              }
          },
          {
              id: 'startTime', header: "Starts", accessorFn: (s) => s?.startTime, cell: ({ row }) => {
                  const s = row.original;
                  return <div>{hm(s.startTime)}</div>;
              }
          },
          {
              id: 'endTime', header: "Ends", accessorFn: (s) => [s?.endTime, minutesOf(hm(s?.endTime)) <= minutesOf(hm(s?.startTime)) ? ' (next day)' : '']?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                  const s = row.original;
                  return <div>{hm(s.endTime)}{minutesOf(hm(s.endTime)) <= minutesOf(hm(s.startTime)) ? ' (next day)' : ''}</div>;
              }
          },
          {
              id: 'column3', header: "Length", accessorFn: (s) => { const len = shiftLength(hm(s?.startTime), hm(s?.endTime)); return Math?.floor(len / 60); }, cell: ({ row }) => {
                  const s = row.original;
                  const len = shiftLength(hm(s.startTime), hm(s.endTime));
                  return <div>{Math.floor(len / 60)}h{len % 60 ? ` ${len % 60} m` : ''}</div>;
              }, meta: { filterType: 'number' }
          },
          {
              id: 'breakStart', header: "Break", accessorFn: (s) => `${hm(s?.breakStart)} – ${hm(s?.breakEnd)}`, cell: ({ row }) => {
                  const s = row.original;
                  return <div>{s.breakStart && s.breakEnd ? `${hm(s.breakStart)} – ${hm(s.breakEnd)}` : <span className="text-amber-700">not set</span>}</div>;
              }
          },
          {
              id: 'actions5', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row }) => {
                  const s = row.original;
                  return <div className="text-right">{mayEdit && <Button variant="ghost" size="sm" onClick={() => setEditing(s)}><Pencil className="mr-1 h-4 w-4"/>Edit</Button>}</div>;
              }
          }
      ]} />
      <p className="mt-3 text-sm text-muted-foreground">
        A shift that ends at or before its start time ends the next morning (a night shift). Hiding a shift removes it from the pickers; past records keep it.
      </p>
      <ShiftDialog shift={editing} onClose={() => setEditing(null)} onSaved={() => { void qc.invalidateQueries({ queryKey: ['shifts'] }); setEditing(null) }} />
    </div>
  )
}

function ShiftDialog({ shift, onClose, onSaved }: { shift: ShiftRow | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const open = shift !== null
  const existing = shift && shift !== 'new' ? shift : null
  const [name, setName] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [breakStart, setBreakStart] = useState('')
  const [breakEnd, setBreakEnd] = useState('')
  const [active, setActive] = useState(true)

  useEffect(() => {
    if (!open) return
    setName(existing?.name ?? ''); setStart(hm(existing?.startTime)); setEnd(hm(existing?.endTime))
    setBreakStart(hm(existing?.breakStart)); setBreakEnd(hm(existing?.breakEnd)); setActive(existing?.isActive ?? true)
  }, [open, existing])

  const oneBreakField = !!breakStart !== !!breakEnd
  const valid = name.trim().length > 0 && !!start && !!end && !oneBreakField && start !== end

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(), startTime: start, endTime: end, isActive: active,
        breakStart: breakStart || null, breakEnd: breakEnd || null,
        breakMinutes: breakStart && breakEnd ? breakLength(breakStart, breakEnd) : 0,
      }
      return existing ? masterApi.updateShift(existing.id, body) : masterApi.createShift(body)
    },
    onSuccess: () => { toast({ title: 'Shift saved' }); onSaved() },
    onError: (e) => toast({ title: 'Cannot save the shift', description: errText(e), variant: 'destructive' }),
  })

  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} size="md" title={existing ? `Edit ${existing.name}` : 'Add shift'}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={!valid || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="space-y-4">
        <div>
          <Label className="mb-1 block">Name</Label>
          <Input value={name} onChange={e => setName(e.target.value)} placeholder="Day" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label className="mb-1 block">Starts</Label><Input type="time" value={start} onChange={e => setStart(e.target.value)} /></div>
          <div><Label className="mb-1 block">Ends</Label><Input type="time" value={end} onChange={e => setEnd(e.target.value)} /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label className="mb-1 block">Break starts</Label><Input type="time" value={breakStart} onChange={e => setBreakStart(e.target.value)} /></div>
          <div><Label className="mb-1 block">Break ends</Label><Input type="time" value={breakEnd} onChange={e => setBreakEnd(e.target.value)} /></div>
        </div>
        {oneBreakField && <p className="text-sm text-red-600">Give both the break start and end, or leave both empty.</p>}
        {start && end && start === end && <p className="text-sm text-red-600">The shift cannot start and end at the same time.</p>}
        <div className="flex items-center justify-between rounded-md border p-3">
          <div><p className="text-sm font-medium">Shown in the pickers</p><p className="text-xs text-muted-foreground">Turn off for a shift that is no longer used.</p></div>
          <Switch checked={active} onCheckedChange={setActive} />
        </div>
      </div>
    </Modal>
  )
}
