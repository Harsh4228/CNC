// Machine page → "Machine connection" tab, under the connector panel, for companies with the Machine connection
// module (docs/machine-rules.md): the last 24 h by state, the machine's part counter against the pieces recorded on
// the tablet, and the history of running / idle / alarm periods.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { PlugZap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { machineStateApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { cn } from '@/lib/utils'
import { MachineSignalBadge } from '@/components/machineState/MachineSignalBadge'
import { SIGNAL_LABEL, minutesText } from '@/lib/machineSignal'
import type { MachineStateRow, PartCountCheck } from '@/types/machineState'

const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong — try again'
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')

const COUNT_TEXT: Record<PartCountCheck['result'], { text: string; tone: string }> = {
  MATCH: { text: 'Counts match', tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
  MACHINE_MORE: { text: 'The machine made more pieces than were recorded on the tablet', tone: 'border-amber-200 bg-amber-50 text-amber-900' },
  TABLET_MORE: { text: 'More pieces were recorded on the tablet than the machine made', tone: 'border-red-200 bg-red-50 text-red-800' },
  NO_MACHINE_DATA: { text: 'No part counter readings from the machine in this period', tone: 'border-slate-200 bg-slate-50 text-slate-700' },
}

export function MachineStateTab({ machineId, machineCode }: { machineId: string; machineCode: string }) {
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['machine-signal', machineId], queryFn: () => machineStateApi.status(machineId), refetchInterval: 30_000 })
  const history = useQuery({ queryKey: ['machine-signal-history', machineId], queryFn: () => machineStateApi.history(machineId) })
  const counts = useQuery({ queryKey: ['machine-part-count', machineId], queryFn: () => machineStateApi.partCount(machineId) })
  useLiveEvents(['machine-signal', 'stop-reason-needed', 'stop-reason-given'], (_e, d) => {
    if (d.machineId !== machineId) return
    for (const k of ['machine-signal', 'machine-signal-history', 'machine-part-count']) void qc.invalidateQueries({ queryKey: [k, machineId] })
  })


  if (status.isLoading) return <MachineLoader label="Loading machine connection..." size="sm" />
  if (status.error || !status.data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm">
        <p className="text-destructive">{errText(status.error)}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void status.refetch()}>Try again</Button>
      </CardContent></Card>
    )
  }
  const s = status.data
  const h = s.last24h
  const c = counts.data

  const columns: ColumnDef<MachineStateRow>[] = [
    { accessorKey: 'state', header: 'State', cell: ({ row }) => <b>{SIGNAL_LABEL[row.original.state]}</b>, meta: { filterType: 'select' } },
    { accessorKey: 'startedAt', header: 'From', cell: ({ row }) => time(row.original.startedAt) },
    { accessorKey: 'endedAt', header: 'To', cell: ({ row }) => row.original.endedAt ? time(row.original.endedAt) : <span className="font-medium">now</span> },
    {
      id: 'minutes', header: 'Duration',
      accessorFn: (r) => ((r.endedAt ? new Date(r.endedAt).getTime() : Date.now()) - new Date(r.startedAt).getTime()) / 60000,
      cell: ({ getValue }) => minutesText(getValue() as number),
    },
    { id: 'spindle', header: 'Spindle', accessorFn: (r) => (r.spindleOn ? 'On' : 'Off') },
    { id: 'alarm', header: 'Alarm', accessorFn: (r) => [r.alarmCode, r.alarmText].filter(Boolean).join(' — ') || '—' },
    {
      id: 'counter', header: 'Part counter',
      accessorFn: (r) => (r.partCountStart === null ? '—' : r.partCountEnd !== null && r.partCountEnd !== r.partCountStart ? `${r.partCountStart} → ${r.partCountEnd}` : String(r.partCountStart)),
    },
    {
      id: 'followUp', header: 'Follow-up',
      accessorFn: (r) => [r.downtimeReason === 'NOT_GIVEN' ? 'Waiting for reason' : r.downtimeReason ? `Reason: ${r.downtimeReason.replace(/_/g, ' ').toLowerCase()}` : '', r.ticketNo ? `Ticket ${r.ticketNo}` : ''].filter(Boolean).join(' · ') || '—',
    },
  ]

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><PlugZap className="h-5 w-5" aria-hidden />Now</CardTitle>
            <CardDescription>What {machineCode} reports itself through its connector.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {s.connected ? <MachineSignalBadge signal={s} className="text-sm" /> : (
              <p className="text-sm text-muted-foreground">Not connected yet: make a connector key above and put it in the SpindleIQ Connector.</p>
            )}
            {h && h.reportedMin > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Last 24 hours</p>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  {[
                    ['Running', h.runningMin], ['Spindle on', h.spindleMin], ['Stopped', h.idleMin], ['Alarm', h.alarmMin], ['Switched off', h.offMin],
                  ].map(([label, min]) => (
                    <div key={label as string} className="rounded-md border p-2">
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className="text-base font-semibold tabular-nums">{minutesText(min as number)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

      </div>

      <Card>
        <CardHeader>
          <CardTitle>Part count check — last 24 hours</CardTitle>
          <CardDescription>Pieces the machine's counter counted against pieces recorded on the tablet (good + rejected) on this machine.</CardDescription>
        </CardHeader>
        <CardContent>
          {counts.isLoading ? <MachineLoader label="Counting..." size="sm" /> : counts.error ? (
            <div className="text-sm"><p className="text-destructive">{errText(counts.error)}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => void counts.refetch()}>Try again</Button></div>
          ) : c && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Machine counted</p><p className="text-xl font-bold tabular-nums">{c.machineCount ?? '—'} pcs</p></div>
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Recorded on the tablet</p><p className="text-xl font-bold tabular-nums">{c.tabletCount} pcs</p></div>
                <div className="col-span-2 rounded-md border p-3 sm:col-span-1"><p className="text-xs text-muted-foreground">Difference</p><p className="text-xl font-bold tabular-nums">{c.result === 'NO_MACHINE_DATA' ? '—' : `${c.difference > 0 ? '+' : ''}${c.difference} pcs`}</p></div>
              </div>
              <p className={cn('rounded-md border px-3 py-2 text-sm font-medium', COUNT_TEXT[c.result].tone)}>{COUNT_TEXT[c.result].text}</p>
              {c.jobs.length > 0 && (
                <p className="text-xs text-muted-foreground">Tablet pieces by job: {c.jobs.map((j) => `${j.jcNo} ${j.tabletPieces} pcs`).join(' · ')}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>State history — last 24 hours</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable tableId="pages-master-machine-connection-history" columns={columns} data={history.data ?? []} isLoading={history.isLoading}
            error={history.error ? errText(history.error) : undefined} onRetry={() => { void history.refetch() }}
            emptyMessage="No reports from this machine in the last 24 hours." />
        </CardContent>
      </Card>

    </div>
  )
}
