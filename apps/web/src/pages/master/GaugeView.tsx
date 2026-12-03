// Master → Instruments & Equipment → one instrument (/master/gauges/:id): everything about it read-only — identity,
// price, calibration (last, due, how often, status) and its calibration history. "Edit" opens the form.
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Edit, Ruler } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi, toolroomApi } from '@/lib/api'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import type { Gauge } from '@/types'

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

  if (isLoading) return <MachineLoader label="Loading instrument..." />
  if (isError) return (
    <div className="flex items-center gap-3 p-6 text-sm text-destructive">Could not load the instrument.<Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  if (!g) return <div className="p-6 text-sm text-muted-foreground">Instrument not found.</div>

  const due = g.nextCalibrationDue ? new Date(g.nextCalibrationDue) : null
  const daysLeft = due ? Math.ceil((due.getTime() - Date.now()) / 86_400_000) : null
  const range = g.rangeText || (g.rangeMax != null ? `${g.rangeMin ?? 0}-${g.rangeMax}` : null)

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${g.code} · ${g.gaugeType || g.name}`}
        description={[g.make, range && `Range ${range}`].filter(Boolean).join(' · ') || undefined}
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Instruments & Equipment', href: '/master/gauges' }, { label: g.code }]}
        backHref="/master/gauges"
        actions={canEdit('master/gauges') ? <Button onClick={() => navigate(`/master/gauges/${g.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</Button> : undefined}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="rounded-xl border bg-card p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Ruler className="h-4 w-4 text-muted-foreground" />Instrument</p>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Field label="Instrument ID" value={g.code} mono />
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
    </div>
  )
}
