// Master → Instruments & Equipment → one instrument (/master/gauges/:id): everything about it read-only — identity,
// price, calibration (last, due, how often, status) and its calibration history. "Edit" opens the form.
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck, CalendarClock, Edit, MapPin, PackageMinus, Ruler, Send, Undo2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { EmployeeCombobox } from '@/components/shared/EmployeeCombobox'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { RecordPhotoPanel } from '@/components/shared/PhotoPanel'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { WHERE, whereOf } from './gaugeState'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi, toolroomApi } from '@/lib/api'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import type { Gauge } from '@/types'

interface IssueLog { id: string; issuedToName: string | null; issuedAt: string; returnedAt: string | null; purpose: string | null }
type Act = 'issue' | 'calibration-out' | 'calibrated' | null
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }
const apiErr = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message

interface CalLog { id: string; calibrationDate: string; doneBy: string | null; certificateNo: string | null; validUntil: string | null; result: string | null; notes: string | null }

const dash = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v))

function Field({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('break-words text-sm font-medium', mono && 'font-mono')}>{value}</p>
    </div>
  )
}

export default function GaugeView() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { can, canEdit } = usePermissions()
  // No single-get endpoint for instruments: found in the list (as the form does)
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['gauges', 'form-source'],
    queryFn: () => masterApi.getGauges({ page: 1, limit: 500 }),
  })
  const g = ((data?.items as Gauge[] | undefined) ?? []).find((x) => x.id === id) ?? null
  const seeLogs = can('toolroom.view') || can('toolroom.edit') || can('toolroom.gauges')
  const logs = useQuery<{ items?: CalLog[] } | CalLog[]>({
    queryKey: ['calibration-logs', id],
    queryFn: () => toolroomApi.getCalibrationLogs({ gaugeId: id, page: 1, limit: 100 }),
    enabled: !!id && seeLogs,
  })
  const logRows: CalLog[] = Array.isArray(logs.data) ? logs.data : logs.data?.items ?? []
  const issues = useQuery<{ items?: IssueLog[] } | IssueLog[]>({
    queryKey: ['gauge-issues', id],
    queryFn: () => toolroomApi.getGaugeIssues({ gaugeId: id, page: 1, limit: 50 }),
    enabled: !!id && seeLogs,
  })
  const issueRows: IssueLog[] = Array.isArray(issues.data) ? issues.data : issues.data?.items ?? []
  const canMove = can('toolroom.gauges')
  const [act, setAct] = useState<Act>(null)
  const qc = useQueryClient()
  const refresh = () => { for (const k of ['gauges', 'gauge-issues', 'calibration-logs']) void qc.invalidateQueries({ queryKey: [k] }) }
  const giveBack = useMutation({
    mutationFn: () => toolroomApi.returnGauge(id!, g!.openIssueId!),
    onSuccess: () => { refresh(); toast({ title: 'Back in the store' }) },
    onError: (e) => toast({ title: 'Not saved', description: apiErr(e), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading instrument..." />
  if (isError) return (
    <div className="flex items-center gap-3 p-6 text-sm text-destructive">Could not load the instrument.<Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  if (!g) return <div className="p-6 text-sm text-muted-foreground">Instrument not found.</div>

  const where = whereOf(g)
  const due = g.nextCalibrationDue ? new Date(g.nextCalibrationDue) : null
  const daysLeft = due ? Math.ceil((due.getTime() - Date.now()) / 86_400_000) : null
  const range = g.rangeText || (g.rangeMax != null ? `${g.rangeMin ?? 0}-${g.rangeMax}` : null)

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${g.code} · ${g.gaugeType || g.name}`}
        description={[g.make, range && `Range ${range}`].filter(Boolean).join(' · ') || undefined}
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Instruments & Gauges', href: '/master/gauges' }, { label: g.code }]}
        backHref="/master/gauges"
        actions={canEdit('master/gauges') ? <Button onClick={() => navigate(`/master/gauges/${g.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</Button> : undefined}
      />

      {/* Where it is now — each instrument is one piece: in the store, with someone, or out for calibration */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <MapPin className="h-5 w-5 text-muted-foreground" />
        <Badge variant="outline" className={cn('text-sm', WHERE[where].cls)}>{WHERE[where].label}</Badge>
        <span className="min-w-0 flex-1 text-sm">
          {where === 'issued' && <>With <b>{g.heldBy}</b> since {formatDate(g.heldSince!)}</>}
          {where === 'calibration' && <>Sent{g.calibrationSentTo ? <> to <b>{g.calibrationSentTo}</b></> : ''}{g.calibrationSentAt ? ` on ${formatDate(g.calibrationSentAt)}` : ''} — record the calibration when it is back</>}
          {where === 'store' && <>In the store{g.storageLocation ? <> · <b>{g.storageLocation}</b></> : ''}</>}
          {where === 'retired' && 'Not in use (inactive)'}
        </span>
        {canMove && where === 'store' && <>
          <Button size="sm" onClick={() => setAct('issue')}><PackageMinus className="mr-1.5 h-4 w-4" />Issue</Button>
          <Button size="sm" variant="outline" onClick={() => setAct('calibration-out')}><Send className="mr-1.5 h-4 w-4" />Send for calibration</Button>
        </>}
        {canMove && where === 'issued' && g.openIssueId && (
          <Button size="sm" disabled={giveBack.isPending} onClick={() => giveBack.mutate()}><Undo2 className="mr-1.5 h-4 w-4" />Returned to store</Button>
        )}
        {canMove && where !== 'retired' && where !== 'issued' && (
          <Button size="sm" variant={where === 'calibration' ? 'default' : 'outline'} onClick={() => setAct('calibrated')}><CalendarCheck className="mr-1.5 h-4 w-4" />Record calibration</Button>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="rounded-xl border bg-card p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Ruler className="h-4 w-4 text-muted-foreground" />Instrument</p>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Field label="Instrument ID" value={g.code} mono />
            <Field label="Type" value={dash(g.category)} />
            <Field label="Description" value={dash(g.gaugeType)} />
            <Field label="Name" value={dash(g.name)} />
            <Field label="Serial no." value={dash(g.serialNo)} mono />
            <Field label="Make" value={dash(g.make)} />
            <Field label="Range" value={dash(range)} />
            <Field label="Least count" value={g.leastCount != null ? `${Number(g.leastCount)} mm` : '—'} />
            <Field label="Price" value={g.price != null ? formatCurrency(Number(g.price)) : '—'} />
            <Field label="Location" value={dash(g.storageLocation)} />
            <Field label="Active" value={g.isActive ? 'Yes' : 'No'} />
          </div>
        </section>

        <section className="rounded-xl border bg-card p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><CalendarClock className="h-4 w-4 text-muted-foreground" />Calibration</p>
          <div className="mb-3 flex items-center justify-between gap-2">
            <StatusBadge status={g.calibrationStatus} />
            {daysLeft !== null && (
              <span className={cn('text-sm font-semibold', daysLeft < 0 ? 'text-red-700' : daysLeft <= 30 ? 'text-amber-700' : 'text-green-700')}>
                {daysLeft < 0 ? `${-daysLeft} days overdue` : daysLeft === 0 ? 'Due today' : `${daysLeft} days left`}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Calibrated on" value={g.lastCalibratedAt ? formatDate(g.lastCalibratedAt) : '—'} />
            <Field label="Due date" value={g.nextCalibrationDue ? formatDate(g.nextCalibrationDue) : '—'} />
            <Field label="Every" value={g.calibrationFrequencyDays ? (g.calibrationFrequencyDays === 365 ? '1 year' : `${g.calibrationFrequencyDays} days`) : '—'} />
            <Field label="Certificate no." value={dash(g.certificateNo)} mono />
          </div>
        </section>
      </div>

      {/* Photos in a compact box, as on tools and inserts */}
      <div className="max-w-md"><RecordPhotoPanel entity="gauge" id={g.id} canEdit={canEdit('master/gauges')} /></div>

      {seeLogs && (
        <section className="rounded-xl border bg-card p-4">
          <p className="mb-3 text-sm font-semibold">Issue history</p>
          {issues.isLoading ? <MachineLoader size="sm" /> : !issueRows.length ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Never issued yet.</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {issueRows.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                  <span className="font-medium">{l.issuedToName ?? '—'}</span>
                  <span className="text-muted-foreground">{formatDate(l.issuedAt)} → {l.returnedAt ? formatDate(l.returnedAt) : <b className="text-sky-700">still out</b>}</span>
                  {l.purpose && <span className="text-xs text-muted-foreground">{l.purpose}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {seeLogs && (
        <section className="rounded-xl border bg-card p-4">
          <p className="mb-3 text-sm font-semibold">Calibration history</p>
          {logs.isLoading ? <MachineLoader size="sm" /> : !logRows.length ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No calibration recorded here yet — record one under Tool Room → Instrument calibration.</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {logRows.map((l) => (
                <li key={l.id} className="grid grid-cols-2 gap-2 px-3 py-2 md:grid-cols-[8rem_8rem_6rem_minmax(0,1fr)]">
                  <span className="font-medium">{formatDate(l.calibrationDate)}</span>
                  <span className="text-muted-foreground">valid to {l.validUntil ? formatDate(l.validUntil) : '—'}</span>
                  <span>{l.result ? <StatusBadge status={l.result} /> : '—'}</span>
                  <span className="min-w-0 text-xs text-muted-foreground">{[l.doneBy, l.certificateNo && `Cert ${l.certificateNo}`, l.notes].filter(Boolean).join(' · ') || '—'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {act === 'issue' && <IssueDialog g={g} onClose={() => setAct(null)} onDone={refresh} />}
      {act === 'calibration-out' && <SendDialog g={g} onClose={() => setAct(null)} onDone={refresh} />}
      {act === 'calibrated' && <CalibratedDialog g={g} onClose={() => setAct(null)} onDone={refresh} />}
    </div>
  )
}

function IssueDialog({ g, onClose, onDone }: { g: Gauge; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState('')
  const [purpose, setPurpose] = useState('')
  const save = useMutation({
    mutationFn: () => toolroomApi.issueGauge(g.id, { issuedTo: to, purpose: purpose || null }),
    onSuccess: () => { onDone(); toast({ title: `${g.code} issued` }); onClose() },
    onError: (e) => toast({ title: 'Not issued', description: apiErr(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Issue ${g.code}`} description={g.gaugeType || g.name} size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!to || save.isPending} onClick={() => save.mutate()}>Issue</Button></>}>
      <div className="space-y-3">
        <FormField label="Issued to" required><EmployeeCombobox addNew value={to} onChange={setTo} placeholder="Pick the person" /></FormField>
        <FormField label="Purpose"><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Final inspection, machine CNC-1" /></FormField>
      </div>
    </Modal>
  )
}

function SendDialog({ g, onClose, onDone }: { g: Gauge; onClose: () => void; onDone: () => void }) {
  const [sentTo, setSentTo] = useState('')
  const [date, setDate] = useState(today())
  const save = useMutation({
    mutationFn: () => toolroomApi.sendGaugeForCalibration(g.id, { sentTo: sentTo || null, date: date || null }),
    onSuccess: () => { onDone(); toast({ title: `${g.code} sent for calibration` }); onClose() },
    onError: (e) => toast({ title: 'Not saved', description: apiErr(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Send ${g.code} for calibration`} description="It cannot be issued until the calibration is recorded" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={save.isPending} onClick={() => save.mutate()}>Send</Button></>}>
      <div className="space-y-3">
        <FormField label="Sent to" hint="Calibration lab / agency"><Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} /></FormField>
        <FormField label="Date"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
      </div>
    </Modal>
  )
}

function CalibratedDialog({ g, onClose, onDone }: { g: Gauge; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ calibrationDate: today(), result: 'PASS', doneBy: g.calibrationSentTo ?? '', certificateNo: '', validUntil: '', notes: '' })
  const save = useMutation({
    mutationFn: () => toolroomApi.recordCalibration(g.id, { ...f, validUntil: f.validUntil || null }),
    onSuccess: () => { onDone(); toast({ title: `Calibration of ${g.code} recorded` }); onClose() },
    onError: (e) => toast({ title: 'Not saved', description: apiErr(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Calibration of ${g.code}`} description="Brings it back to the store with the new due date" size="md"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Calibrated on" required><Input type="date" max={today()} value={f.calibrationDate} onChange={(e) => setF({ ...f, calibrationDate: e.target.value })} /></FormField>
          <FormField label="Result" required>
            <div className="flex gap-2">
              {(['PASS', 'FAIL'] as const).map((r) => (
                <button key={r} type="button" aria-pressed={f.result === r} onClick={() => setF({ ...f, result: r })}
                  className={cn('h-9 flex-1 rounded-md border text-sm font-semibold', f.result === r ? (r === 'PASS' ? 'border-green-600 bg-green-600 text-white' : 'border-red-600 bg-red-600 text-white') : 'hover:bg-muted')}>{r === 'PASS' ? 'Pass' : 'Fail'}</button>
              ))}
            </div>
          </FormField>
          <FormField label="Done by" hint="Lab / person"><Input value={f.doneBy} onChange={(e) => setF({ ...f, doneBy: e.target.value })} /></FormField>
          <FormField label="Certificate no."><Input value={f.certificateNo} onChange={(e) => setF({ ...f, certificateNo: e.target.value })} /></FormField>
          <FormField label="Valid until" hint={`Blank = + ${g.calibrationFrequencyDays ?? 365} days`}><Input type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></FormField>
        </div>
        <FormField label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
      </div>
    </Modal>
  )
}
